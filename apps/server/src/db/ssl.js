/**
 * Connection options for the database. The certificate is checked when
 * DATABASE_CA_CERT holds the provider's CA certificate (Supabase: Database
 * settings > SSL configuration). Without it the connection is encrypted, but
 * nothing proves that the other end is the real database.
 */
export function databaseConnection(databaseUrl, { remote, caCert = '' }) {
  if (!remote) return { connectionString: databaseUrl, ssl: false };
  // Dashboards often store a multi-line value with \n written out
  const ca = caCert.replace(/\\n/g, '\n').trim();
  if (!ca) return { connectionString: databaseUrl, ssl: { rejectUnauthorized: false } };
  const url = new URL(databaseUrl);
  // pg lets sslmode in the address replace the ssl option, certificate included
  for (const name of ['sslmode', 'sslrootcert', 'uselibpqcompat']) url.searchParams.delete(name);
  return { connectionString: url.toString(), ssl: { ca, rejectUnauthorized: true } };
}
