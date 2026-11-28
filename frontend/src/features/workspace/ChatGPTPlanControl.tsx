import { useState } from 'react'
import { Button } from '../../shared/components/Button'
import type { ChatGPTPlan } from './useChatGPTPlan'

function PairingCode({ code }: { code: string }) {
  const [notice, setNotice] = useState('')
  async function copy() {
    try { await navigator.clipboard.writeText(code); setNotice('Code copied.') }
    catch { setNotice('Select the code to copy it manually.') }
  }
  return <>
    <p>Copy this Studyspace code, then open the pairing page to enter it. You’ll continue to OpenAI to connect your plan.</p>
    <p><strong className="pairing-code">{code}</strong> <Button type="button" className="button quiet" onClick={() => void copy()}>Copy code</Button></p>
    <span role="status">{notice}</span>
  </>
}

export function ChatGPTPlanControl({ plan }: { plan: ChatGPTPlan }) {
  if (!plan.available) return null
  return <div className="plan-connection" aria-label="ChatGPT connection" role="group">
    {plan.pairing ? <>
      <PairingCode key={plan.pairing.code} code={plan.pairing.code} />
      <Button type="button" onClick={() => void plan.connect()}>{plan.connecting ? 'Show pairing page' : 'Open pairing page'}</Button>
    </> : <>
      {plan.selected
        ? <p>{plan.expired ? 'Your ChatGPT connection ended. Reconnect to use your plan.' : 'Connected to your ChatGPT plan in this tab.'}</p>
        : <p>Use your own ChatGPT plan for study tools. When you ask, {plan.localPairing ? 'Studyspace on this Mac sends' : 'your browser sends'} your saved note and conversation to OpenAI. Your plan limits apply.</p>}
      {(!plan.selected || plan.expired) && <Button type="button" disabled={plan.connecting} onClick={() => void plan.connect()}>
        {plan.connecting ? 'Connecting…' : plan.localPairing ? 'Pair this Mac' : plan.expired ? 'Reconnect with ChatGPT' : 'Continue with ChatGPT'}
      </Button>}
    </>}
    {(plan.connecting || plan.pairing) && <Button type="button" className="button quiet" onClick={plan.cancel}>Cancel sign-in</Button>}
    {plan.selected && !plan.connecting && !plan.pairing && <Button type="button" className="button quiet" onClick={plan.disconnect}>
      {plan.expired ? 'Use Amazon Bedrock' : 'Disconnect ChatGPT'}
    </Button>}
    {plan.error && <div role="alert" className="error">{plan.error}</div>}
  </div>
}
