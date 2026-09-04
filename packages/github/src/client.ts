import { Octokit } from '@octokit/rest';
import type { ReviewResult } from '@reviba/core';
import { MarkdownRenderer } from '@reviba/report';

export interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
  pullNumber: number;
}

export interface PostReviewResponse {
  reviewId?: number;
  commentsCreated: number;
  commentsUpdated: number;
  summaryUpdated: boolean;
}

async function withGitHubRetry<T>(operation: () => Promise<T>, maxRetries = 3): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (err: unknown) {
      attempt++;
      if (attempt > maxRetries) {
        throw err;
      }

      const status = (err as { status?: number }).status;
      const isRetryable = status === 403 || status === 429 || (status !== undefined && status >= 500);

      if (!isRetryable) {
        throw err;
      }

      const delay = 1000 * Math.pow(2, attempt - 1) + Math.random() * 500;
      console.warn(
        `[Reviba GitHub Resilience] GitHub API error (${status}). Retrying attempt ${attempt}/${maxRetries} in ${Math.round(delay)}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export class GitHubReviewer {
  private octokit: Octokit;
  private config: GitHubConfig;
  private markdownRenderer: MarkdownRenderer;

  constructor(config: GitHubConfig) {
    this.config = config;
    this.octokit = new Octokit({ auth: config.token });
    this.markdownRenderer = new MarkdownRenderer();
  }

  public async fetchPRDiff(): Promise<string> {
    return await withGitHubRetry(async () => {
      const response = await this.octokit.pulls.get({
        owner: this.config.owner,
        repo: this.config.repo,
        pull_number: this.config.pullNumber,
        headers: {
          accept: 'application/vnd.github.v3.diff'
        }
      });

      return response.data as unknown as string;
    });
  }

  /** Fetch PR title + body as the stated intent for `--intent-match`. */
  public async fetchPRMetadata(): Promise<{ title: string; body: string }> {
    return await withGitHubRetry(async () => {
      const response = await this.octokit.pulls.get({
        owner: this.config.owner,
        repo: this.config.repo,
        pull_number: this.config.pullNumber
      });
      return {
        title: response.data.title || '',
        body: response.data.body || ''
      };
    });
  }

  public async postReview(
    result: ReviewResult,
    commitSha?: string
  ): Promise<PostReviewResponse> {
    const { owner, repo, pullNumber } = this.config;
    let commentsCreated = 0;
    let commentsUpdated = 0;

    // 1. Fetch existing inline review comments on this PR
    const existingCommentsMap = new Map<string, number>(); // findingId -> commentId
    try {
      const existingComments = await withGitHubRetry(async () =>
        this.octokit.paginate(this.octokit.pulls.listReviewComments, {
          owner,
          repo,
          pull_number: pullNumber
        })
      );

      for (const comment of existingComments) {
        const match = comment.body.match(/<!-- reviba-finding-id:\s*([a-f0-9]+)\s*-->/);
        if (match && match[1]) {
          existingCommentsMap.set(match[1], comment.id);
        }
      }
    } catch (err) {
      console.warn('Failed to list existing PR review comments for deduplication:', err);
    }

    // 2. Separate into updates vs new inline comments
    const newInlineComments: Array<{
      path: string;
      line: number;
      body: string;
      side?: 'RIGHT';
    }> = [];

    for (const finding of result.findings) {
      const commentBody = this.markdownRenderer.renderInlineComment(finding);
      const existingCommentId = existingCommentsMap.get(finding.id);

      if (existingCommentId) {
        // Update existing comment
        try {
          await withGitHubRetry(async () =>
            this.octokit.pulls.updateReviewComment({
              owner,
              repo,
              comment_id: existingCommentId,
              body: commentBody
            })
          );
          commentsUpdated++;
        } catch (err) {
          console.warn(`Failed to update review comment ${existingCommentId}:`, err);
        }
      } else {
        // Queue for new review comment
        newInlineComments.push({
          path: finding.file.replace(/\\/g, '/'),
          line: finding.line_end || finding.line_start,
          side: 'RIGHT',
          body: commentBody
        });
      }
    }

    // 3. Post new review with batch inline comments if any exist
    let reviewId: number | undefined;
    const summaryMarkdown = this.markdownRenderer.renderPRSummary(result);

    if (newInlineComments.length > 0) {
      try {
        const response = await withGitHubRetry(async () =>
          this.octokit.pulls.createReview({
            owner,
            repo,
            pull_number: pullNumber,
            commit_id: commitSha,
            event: result.summary.critical > 0 ? 'REQUEST_CHANGES' : 'COMMENT',
            body: 'Reviba identified actionable code review findings below.',
            comments: newInlineComments
          })
        );
        reviewId = response.data.id;
        commentsCreated = newInlineComments.length;
      } catch (err) {
        console.warn('Failed to post batch review comments:', err);
      }
    }

    // 4. Update or post top-level PR Summary Comment
    let summaryUpdated = false;
    try {
      const issueComments = await withGitHubRetry(async () =>
        this.octokit.paginate(this.octokit.issues.listComments, {
          owner,
          repo,
          issue_number: pullNumber
        })
      );

      const existingSummary = issueComments.find((c) =>
        c.body?.includes('<!-- reviba-pr-summary -->')
      );

      if (existingSummary) {
        await withGitHubRetry(async () =>
          this.octokit.issues.updateComment({
            owner,
            repo,
            comment_id: existingSummary.id,
            body: summaryMarkdown
          })
        );
        summaryUpdated = true;
      } else {
        await withGitHubRetry(async () =>
          this.octokit.issues.createComment({
            owner,
            repo,
            issue_number: pullNumber,
            body: summaryMarkdown
          })
        );
        summaryUpdated = true;
      }
    } catch (err) {
      console.warn('Failed to update top-level PR summary comment:', err);
    }

    return {
      reviewId,
      commentsCreated,
      commentsUpdated,
      summaryUpdated
    };
  }
}
