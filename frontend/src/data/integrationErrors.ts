/**
 * What the Integrations page says when a request fails.
 *
 * The integration routes answer with `{detail: {code}}`, which the API client
 * deliberately reduces to "Request failed (409)." (api/errors.ts shows only a
 * `message`). So the cause is named here, from the action and the HTTP
 * status: a taken name is a taken name, and only a request that got no answer
 * at all is called a connection problem.
 */

export type IntegrationAction = 'load' | 'createIntegration' | 'createKey' | 'enableKey' | 'disableKey' | 'revokeKey';

export interface IntegrationFailure {
  message: string;
  /** The name is the problem: show the message under the name field. */
  field: boolean;
  /** The thing acted on no longer exists: the list on screen is out of date. */
  gone: boolean;
}

const WHAT: Record<IntegrationAction, string> = {
  load: 'Integrations could not be loaded.',
  createIntegration: 'The integration was not created.',
  createKey: 'The key was not created.',
  enableKey: 'The key was not enabled.',
  disableKey: 'The key was not disabled.',
  revokeKey: 'The key was not revoked.',
};

/** The HTTP status of an `ApiError`, read by shape so this module needs no API client. */
function statusOf(error: unknown): number | null {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : null;
}

/** The server's own explanation, unless it is only the client's "Request failed (500)." stand-in. */
function serverWords(error: unknown): string {
  const text = error instanceof Error ? error.message.trim() : '';
  if (!text || /^Request failed \(\d+\)\.$/.test(text)) return '';
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

const plain = (message: string): IntegrationFailure => ({ message, field: false, gone: false });
const underField = (message: string): IntegrationFailure => ({ message, field: true, gone: false });
const gone = (message: string): IntegrationFailure => ({ message, field: false, gone: true });

/** `name` is the integration or key the action was about, as the admin typed or sees it. */
export function integrationFailure(action: IntegrationAction, error: unknown, name = ''): IntegrationFailure {
  const status = statusOf(error);
  if (status === null) return plain(`${WHAT[action]} The server did not answer; check the connection and try again.`);
  if (status === 401) return plain('Your admin session has ended. Sign in again.');

  if (action === 'createIntegration') {
    if (status === 409) return underField(`An integration named “${name}” already exists. Choose another name.`);
    if (status === 400) return underField('Enter an integration name.');
  }
  if (action === 'createKey') {
    if (status === 409) {
      return underField(`A key named “${name}” already exists. Key names are unique across every integration and the legacy API keys.`);
    }
    if (status === 400) return underField('Enter a key name.');
    if (status === 404) return gone('This integration no longer exists.');
  }
  if ((action === 'enableKey' || action === 'disableKey' || action === 'revokeKey') && status === 404) {
    return gone(`The key “${name}” no longer exists.`);
  }

  const words = serverWords(error);
  return plain(`${WHAT[action]} ${words || `The server answered with an error (${status}).`}`);
}

const KEY_VERB: Record<'enableKey' | 'disableKey' | 'revokeKey', string> = {
  enableKey: 'enabled',
  disableKey: 'disabled',
  revokeKey: 'revoked',
};

/**
 * The toast for a key action that failed, in the pattern Legacy API keys
 * uses for the same failure: the key by name in the title ("Key “ACT” was
 * not revoked"), why in the detail. `gone`: the key no longer exists, so the
 * list on screen is out of date.
 */
export function keyActionFailure(
  action: 'enableKey' | 'disableKey' | 'revokeKey',
  error: unknown,
  name: string,
): { summary: string; detail: string; gone: boolean } {
  const failure = integrationFailure(action, error, name);
  const lead = `${WHAT[action]} `;
  const detail = failure.message.startsWith(lead) ? failure.message.slice(lead.length) : failure.message;
  return { summary: `Key “${name}” was not ${KEY_VERB[action]}`, detail, gone: failure.gone };
}
