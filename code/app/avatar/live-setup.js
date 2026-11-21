document.getElementById('settings').addEventListener('submit', event => {
  event.preventDefault(); const input = document.getElementById('key');
  window.augment.command({ type: 'save-live-settings', key: input.value, creditsConfirmed: document.getElementById('credits').checked });
  input.value = '';
});
window.augment.onEvent(event => { if (event.type === 'error') document.getElementById('status').textContent = event.text; });
