/** Find employee emails at a company domain with Hunter.io (synchronous — a search takes ~2-5s). */
export function createOsintHunterSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  async function post(payload, { signal } = {}) {
    signal?.throwIfAborted();
    const response = await fetchImpl('/api/osint/hunter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    const body = await response.json().catch(() => null);
    signal?.throwIfAborted();
    return { response, body };
  }

  return {
    async searchDomain(domain, { signal } = {}) {
      const { response, body } = await post(
        { action: 'domain', domain },
        { signal },
      );
      if (!response.ok || !body || !Array.isArray(body.emails)) {
        throw new Error('Hunter search unavailable');
      }
      return body;
    },

    /** Email Finder: most likely address for a person at a domain. */
    async findPerson(firstName, lastName, domain, { signal } = {}) {
      const { response, body } = await post(
        { action: 'finder', firstName, lastName, domain },
        { signal },
      );
      if (!response.ok || !body || body.action !== 'finder') {
        throw new Error('Hunter email finder unavailable');
      }
      return body;
    },

    /** Email Verifier: deliverability of one address. */
    async verifyEmail(email, { signal } = {}) {
      const { response, body } = await post(
        { action: 'verifier', email },
        { signal },
      );
      if (!response.ok || !body || body.action !== 'verifier') {
        throw new Error('Hunter email verification unavailable');
      }
      return body;
    },
  };
}
