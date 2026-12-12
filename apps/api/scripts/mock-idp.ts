/** Runs the mock OIDC provider for local development and e2e. Not for production. */
import { startMockIdp, type MockUser } from '../test/support/mock-idp';

if (process.env.NODE_ENV === 'production') {
  console.error('The mock identity provider must never run in production.');
  process.exit(2);
}
const port = Number(process.env.MOCK_IDP_PORT ?? 4455);
const users: MockUser[] = JSON.parse(process.env.MOCK_IDP_USERS ?? '[]');
const idp = await startMockIdp({ port, clientId: process.env.OIDC_CLIENT_ID ?? 'visapath-dev', clientSecret: process.env.OIDC_CLIENT_SECRET ?? 'dev-secret', users });
console.log(`Mock identity provider at ${idp.issuer} with ${users.length} user(s).`);
