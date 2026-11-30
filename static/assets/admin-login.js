// Admin login: trades the password for a session cookie, then reloads into the dashboard.
(() => {
  const form = document.getElementById('login');
  const error = document.getElementById('login-error');
  const button = form.querySelector('button');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    button.disabled = true;
    try {
      const response = await fetch('api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: document.getElementById('password').value }),
      });
      if (response.ok) return location.reload();
      const data = await response.json().catch(() => ({}));
      throw new Error(data.error || 'Login failed.');
    } catch (failure) {
      error.textContent = failure instanceof TypeError ? 'Could not reach the server.' : failure.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
})();
