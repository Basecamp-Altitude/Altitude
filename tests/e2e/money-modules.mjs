// Test-only: a low iteration count for the passphrase key, and the opened money store kept as window.__money. Production code has no such hook.
export const fastMoneyOpen = () => {
  let real;
  Object.defineProperty(window, 'AltitudeMoney', {
    configurable: true,
    get() { return real; },
    set(v) {
      real = v && typeof v.open === 'function'
        ? Object.assign({}, v, { open: (s, o) => v.open(s, Object.assign({ iterations: 1000 }, o)).then(m => { window.__money = m; return m; }) })
        : v;
    }
  });
};
export async function prepareMoneyPage(target) {
  await target.addInitScript(fastMoneyOpen);
}
