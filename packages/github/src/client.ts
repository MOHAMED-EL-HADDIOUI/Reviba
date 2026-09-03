import { Octokit } from '@octokit/rest';
import type { ReviewResult, Finding } from '@reviba/core';
import { MarkdownRenderer } from '@reviba/report';

export interface GitHubConfig {
  token: string;
  owner: string;
  repo: string;
  pullNumber: number;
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
    const response = await this.octokit.pulls.get({
      owner: this.config.owner,
      repo: this.config.repo,
      pull_number: this.config.pullNumber,
      headers: {
        accept: 'application/vnd.github.v3.diff'
      }
    });

    return response.data as unknown as string;
  }

  public async postReview(
    result: ReviewResult,
    commitSha?: string
  ): Promise<{ reviewId?: number; commentsPosted: number }> {
    const summaryMarkdown = this.markdownRenderer.render(result);

    // Prepare line comments
    const inlineComments: Array<{
      path: string;
      line: number;
      body: string;
      side?: 'RIGHT';
    }> = [];

    for (const finding of result.findings) {
      inlineComments.push({
        path: finding.file.replace(/\\/g, '/'),
        line: finding.line_end || finding.line_start,
        side: 'RIGHT',
        body: this.markdownRenderer.renderInlineComment(finding)
      });
    }

    try {
      const response = await this.octokit.pulls.createReview({
        owner: this.config.owner,
        repo: this.config.repo,
        pull_number: this.config.pullNumber,
        commit_id: commitSha,
        event: result.summary.critical > 0 ? 'REQUEST_CHANGES' : 'COMMENT',
        body: summaryMarkdown,
        comments: inlineComments.length > 0 ? inlineComments : undefined
      });

      return {
        reviewId: response.data.id,
        commentsPosted: inlineComments.length
      };
    } catch (err) {
      console.warn('Failed to post inline review comments, falling back to top-level PR comment:', err);
      // Fallback: post issue comment with markdown summary
      await this.octokit.issues.createComment({
        owner: this.config.owner,
        repo: this.config.repo,
        issue_number: this.config.pullNumber,
        body: summaryMarkdown
      });

      return {
        commentsPosted: 0
      };
    }
  }
}
