/** Preferred runtime entry: remote container/CDP only, with no local fallback. */
import { createSeatFixtureBrowser, type SeatFixtureOptions } from './index.js';
import { RemoteSeatContainerDriver, type RemoteSeatDriverOptions } from './remote-driver.js';
export type RemoteSeatFixtureOptions = Omit<SeatFixtureOptions, 'driver'> & Omit<RemoteSeatDriverOptions, 'env'>;
export function createRemoteSeatFixtureBrowser(options: RemoteSeatFixtureOptions) {
  const driver = new RemoteSeatContainerDriver({ broker: options.broker, allowedServiceOrigins: options.allowedServiceOrigins, env: options.env, ...(options.connect ? { connect: options.connect } : {}), ...(options.now ? { now: options.now } : {}) });
  return createSeatFixtureBrowser({ driver, authority: options.authority, scope: options.scope, fixtureBase: options.fixtureBase, verifier: options.verifier, env: options.env });
}
export { RemoteSeatContainerDriver } from './remote-driver.js';
export type { RemoteSeatLease, RemoteSeatLeaseBroker, RemoteSeatDriverOptions } from './remote-driver.js';
export { AuthenticatedRemoteSeatLeaseBroker } from './remote-broker.js';
export type { RemoteSeatBrokerClientOptions } from './remote-broker.js';
