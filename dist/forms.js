const form = document.querySelector('[data-site-form]');

if (form) {
  const submit = form.querySelector('button[type="submit"]');
  const status = form.querySelector('.form-status');
  const isApplication = form.action.endsWith('/application');

  function showStatus(message, result) {
    status.textContent = message;
    status.dataset.result = result;
  }

  async function checkAvailability() {
    try {
      const response = await fetch('/api/forms/status');
      const { ready } = response.ok ? await response.json() : {};
      if (ready) {
        submit.disabled = false;
        showStatus('', '');
        return;
      }
    } catch {
      // The disabled submit button prevents submissions until the service is reachable.
    }
    showStatus(isApplication ? 'Applications aren’t open just yet.' : 'The enquiry form is temporarily unavailable.', 'error');
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;

    const submission = new FormData(form);
    if (isApplication && submission.get('cv').size > 5 * 1024 * 1024) {
      showStatus('Please choose a PDF that is 5 MB or smaller.', 'error');
      return;
    }

    submit.disabled = true;
    form.setAttribute('aria-busy', 'true');
    showStatus('Sending…', '');
    try {
      const response = await fetch(form.action, { method: 'POST', body: submission });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        showStatus(result.message || 'We couldn’t send this. Please try again.', 'error');
        return;
      }
      form.reset();
      showStatus(isApplication ? 'Application sent. Thanks for getting in touch.' : 'Enquiry sent. Thanks for getting in touch.', 'success');
    } catch {
      showStatus('We couldn’t confirm it was sent. Please try again.', 'error');
    } finally {
      form.removeAttribute('aria-busy');
      submit.disabled = false;
    }
  });

  checkAvailability();
}
