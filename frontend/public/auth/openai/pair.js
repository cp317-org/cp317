(() => {
  const form = document.querySelector('#pair-form')
  const code = document.querySelector('#pair-code')
  const button = form.querySelector('button')
  const status = document.querySelector('#status')
  if (location.protocol !== 'http:' || location.hostname !== '127.0.0.1') {
    status.textContent = 'Open the pairing page from Studyspace running on your Mac.'
    code.disabled = true
    return
  }
  button.disabled = false

  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (button.disabled) return
    const value = code.value.trim().toUpperCase()
    if (!/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/.test(value)) {
      status.textContent = 'Enter the eight characters shown in your Studyspace tab.'
      code.focus()
      return
    }
    button.disabled = true
    status.textContent = 'Checking your code…'
    try {
      const csrf = document.cookie.split('; ').find(cookie => cookie.startsWith('csrftoken='))
      if (!csrf) throw new Error('Sign in to Studyspace in the original tab, then request a new code.')
      const response = await fetch('/api/chatgpt/pair/', {
        method: 'POST', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'X-CSRFToken': decodeURIComponent(csrf.slice(10)) },
        body: JSON.stringify({ pairing_code: value }),
      })
      if (!response.ok) {
        const detail = response.status === 429 ? 'Too many attempts. Wait a minute and request a new code.' :
          response.status === 403 ? 'Your Studyspace session changed. Sign in again and request a new code.' :
          response.status >= 500 ? 'Studyspace could not start sign-in. Return to the original tab and try again.' :
          'That code is invalid or has expired. Check the code in your Studyspace tab.'
        throw new Error(detail)
      }
      const body = await response.json()
      const to = new URL(body.authorization_url)
      if (to.origin !== 'https://auth.openai.com' || to.pathname !== '/api/accounts/authorize' ||
          to.username || to.password || to.searchParams.get('redirect_uri') !== location.origin + '/auth/callback') {
        throw new Error('Studyspace could not verify the sign-in address. Request a new code.')
      }
      code.value = ''
      status.textContent = 'Opening OpenAI…'
      location.replace(to.href)
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not reach Studyspace. Try again.'
      button.disabled = false
    }
  })
})()
