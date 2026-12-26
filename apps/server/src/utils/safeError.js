/**
 * An error in a form that is safe to log. Drizzle puts a failed query's values in its
 * message, and Postgres quotes them in `detail`: password hashes, emails, amounts and
 * notes would end up in the hosting logs. This keeps what a fix needs: the SQL text
 * (placeholders only), the database's code and message, and where it happened.
 */
export function safeError(err) {
  if (!err || typeof err !== 'object' || !('query' in err && 'params' in err)) return err;
  const frames = String(err.stack || '').split('\n').filter((line) => /^\s+at /.test(line)).join('\n');
  return {
    name: err.name,
    query: err.query,
    code: err.cause?.code,
    constraint: err.cause?.constraint,
    // A bad value is quoted in the message of class 22 errors
    reason: /^22/.test(err.cause?.code || '') ? 'invalid value' : err.cause?.message,
    stack: frames
  };
}
