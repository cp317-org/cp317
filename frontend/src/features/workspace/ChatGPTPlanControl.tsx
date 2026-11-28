import { Button } from '../../shared/components/Button'
import type { ChatGPTPlan } from './useChatGPTPlan'

export function ChatGPTPlanControl({ plan }: { plan: ChatGPTPlan }) {
  if (!plan.available) return null
  return <div className="plan-connection" aria-label="ChatGPT connection" role="group">
    {plan.selected
      ? <p>{plan.expired ? 'Your ChatGPT connection ended. Reconnect to use your plan.' : 'Connected to your ChatGPT plan in this tab.'}</p>
      : <p>Use your own ChatGPT plan for study tools. When you ask, your browser sends your saved note and conversation to OpenAI. Your plan limits apply.</p>}
    {(!plan.selected || plan.expired) && <Button type="button" disabled={plan.connecting} onClick={() => void plan.connect()}>
      {plan.connecting ? 'Connecting…' : plan.expired ? 'Reconnect with ChatGPT' : 'Continue with ChatGPT'}
    </Button>}
    {plan.connecting && <Button type="button" className="button quiet" onClick={plan.cancel}>Cancel sign-in</Button>}
    {plan.selected && !plan.connecting && <Button type="button" className="button quiet" onClick={plan.disconnect}>
      {plan.expired ? 'Use Amazon Bedrock' : 'Disconnect ChatGPT'}
    </Button>}
    {plan.error && <div role="alert" className="error">{plan.error}</div>}
  </div>
}
