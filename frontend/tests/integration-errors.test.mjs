/**
 * What the Integrations page says when a request fails
 * (src/data/integrationErrors.ts). The API answers these routes with
 * {detail: {code}} objects, which the client reduces to "Request failed (409).",
 * so the page names the cause from the HTTP status and the action instead.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { integrationFailure, keyActionFailure } from '../src/data/integrationErrors.ts';

/** What api/client.ts throws: an Error with the HTTP status. */
const http = (status, message = `Request failed (${status}).`) => Object.assign(new Error(message), { status });
const offline = new TypeError('Failed to fetch');

test('a duplicate integration name is named, under the field', () => {
  assert.deepEqual(integrationFailure('createIntegration', http(409), 'FloorHub'), {
    message: 'An integration named “FloorHub” already exists. Choose another name.', field: true, gone: false,
  });
});

test('a duplicate key name says that legacy keys count too', () => {
  assert.deepEqual(integrationFailure('createKey', http(409), 'ACT'), {
    message: 'A key named “ACT” already exists. Key names are unique across every integration and the legacy API keys.',
    field: true, gone: false,
  });
});

test('an empty name refused by the server reads like the local check', () => {
  assert.deepEqual(integrationFailure('createIntegration', http(400)), { message: 'Enter an integration name.', field: true, gone: false });
  assert.deepEqual(integrationFailure('createKey', http(400)), { message: 'Enter a key name.', field: true, gone: false });
});

test('something deleted elsewhere is reported as gone, so the page can reload', () => {
  assert.deepEqual(integrationFailure('createKey', http(404)), { message: 'This integration no longer exists.', field: false, gone: true });
  for (const action of ['enableKey', 'disableKey', 'revokeKey']) {
    assert.deepEqual(integrationFailure(action, http(404, 'API key not found'), 'Old'), {
      message: 'The key “Old” no longer exists.', field: false, gone: true,
    });
  }
});

test('only a request that got no answer is called a connection problem', () => {
  const said = action => integrationFailure(action, offline).message;
  assert.equal(said('load'), 'Integrations could not be loaded. The server did not answer; check the connection and try again.');
  assert.equal(said('createIntegration'), 'The integration was not created. The server did not answer; check the connection and try again.');
  assert.equal(said('createKey'), 'The key was not created. The server did not answer; check the connection and try again.');
  assert.equal(said('enableKey'), 'The key was not enabled. The server did not answer; check the connection and try again.');
  assert.equal(said('disableKey'), 'The key was not disabled. The server did not answer; check the connection and try again.');
  assert.equal(said('revokeKey'), 'The key was not revoked. The server did not answer; check the connection and try again.');
  assert.deepEqual(integrationFailure('load', offline), {
    message: 'Integrations could not be loaded. The server did not answer; check the connection and try again.', field: false, gone: false,
  });
});

test('a server error carries its status, and the server\'s own words when it sent any', () => {
  assert.equal(integrationFailure('load', http(500)).message, 'Integrations could not be loaded. The server answered with an error (500).');
  assert.equal(integrationFailure('revokeKey', http(503)).message, 'The key was not revoked. The server answered with an error (503).');
  assert.equal(
    integrationFailure('createKey', http(422, 'scopes: List should have at least 1 item')).message,
    'The key was not created. scopes: List should have at least 1 item.',
  );
  assert.equal(integrationFailure('load', http(500, 'Database is locked.')).message, 'Integrations could not be loaded. Database is locked.');
});

test('an expired session says so instead of blaming the connection', () => {
  assert.equal(integrationFailure('load', http(401, 'Not authenticated')).message, 'Your admin session has ended. Sign in again.');
  assert.equal(integrationFailure('createKey', http(401)).message, 'Your admin session has ended. Sign in again.');
});

test('anything else that is thrown still produces a sentence', () => {
  assert.equal(integrationFailure('load', 'boom').message, 'Integrations could not be loaded. The server did not answer; check the connection and try again.');
  assert.equal(integrationFailure('load', null).message, 'Integrations could not be loaded. The server did not answer; check the connection and try again.');
});

test('a key action that failed is titled like the same failure on Legacy API keys: the key by name, then why', () => {
  assert.deepEqual(keyActionFailure('revokeKey', offline, 'ACT'), {
    summary: 'Key “ACT” was not revoked', detail: 'The server did not answer; check the connection and try again.', gone: false,
  });
  assert.deepEqual(keyActionFailure('disableKey', http(503), 'ACT'), {
    summary: 'Key “ACT” was not disabled', detail: 'The server answered with an error (503).', gone: false,
  });
  assert.deepEqual(keyActionFailure('enableKey', http(500, 'Database is locked.'), 'ACT'), {
    summary: 'Key “ACT” was not enabled', detail: 'Database is locked.', gone: false,
  });
  assert.deepEqual(keyActionFailure('revokeKey', http(404, 'API key not found'), 'Old'), {
    summary: 'Key “Old” was not revoked', detail: 'The key “Old” no longer exists.', gone: true,
  });
  assert.deepEqual(keyActionFailure('disableKey', http(401), 'ACT'), {
    summary: 'Key “ACT” was not disabled', detail: 'Your admin session has ended. Sign in again.', gone: false,
  });
});
