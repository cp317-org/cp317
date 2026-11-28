(() => {
  const params = new URLSearchParams(window.location.search)
  history.replaceState(null, '', window.location.pathname)
  const state = params.get('state')
  if (!state) return
  const message = {
    type: 'studyspace:chatgpt-callback', state,
    code: params.get('code'), error: params.get('error'),
    ...(params.has('client_id') ? { client_id: params.get('client_id') } : {}),
  }
  // Some identity pages isolate the popup from its opener. Both transports are same-origin.
  if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel('studyspace:chatgpt:' + state)
    channel.postMessage(message)
    channel.close()
  }
  window.opener?.postMessage(message, window.location.origin)
  window.close()
})()
