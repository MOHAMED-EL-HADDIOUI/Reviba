import sqlite3
import os

def fetch_user_record(db_conn, user_id):
    # Bug: SQL injection via format string
    query = f"SELECT * FROM users WHERE id = '{user_id}'"
    cursor = db_conn.cursor()
    cursor.execute(query)
    return cursor.fetchone()

def read_user_file(base_dir, filename):
    # Bug: Path traversal vulnerability
    full_path = os.path.join(base_dir, filename)
    with open(full_path, 'r') as f:
        return f.read()
