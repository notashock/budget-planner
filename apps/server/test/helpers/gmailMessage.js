let seq = 0;

/** A Gmail API message (format=full) from a bank whose domain signed it. */
export function gmailMessage({
  id = `m${++seq}`, from = 'HDFC Bank InstaAlerts <alerts@hdfcbank.net>', domain = 'hdfcbank.net', subject = 'You have done a UPI txn',
  text, html, at = Date.parse('2026-12-25T06:30:00Z'), auth = `mx.google.com; dkim=pass header.i=@${domain} header.s=s1; dmarc=pass (p=REJECT) header.from=${domain}`
} = {}) {
  const part = (mimeType, body) => ({ mimeType, filename: '', body: { data: Buffer.from(body).toString('base64url') } });
  return {
    id,
    internalDate: String(at),
    payload: {
      mimeType: 'multipart/alternative',
      headers: [
        ...(auth ? [{ name: 'Authentication-Results', value: auth }] : []),
        { name: 'From', value: from },
        { name: 'Subject', value: subject }
      ],
      parts: [...(text ? [part('text/plain', text)] : []), ...(html ? [part('text/html', html)] : [])]
    }
  };
}
