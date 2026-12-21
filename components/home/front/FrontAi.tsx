// The "Add it with AI" seat of the Checkout front (./CheckoutFront): one line, handed to an AI coding tool, adds
// Pantessa Checkout to a site. A server component: the line, the four ways in, the terminal's finished log and the
// code are all in the HTML. Only the moving parts are client children (the copy buttons, the terminal that types,
// the control that swaps the way in), and each of those is drawn by the server first.
//
// Nothing here follows `stocks`: the install is the same either way, so the section reads complete in both states.
// The words and the rules they keep are in ./copy-ai.

import LandingLink from '@/components/home/LandingLink'
import type { FrontSeatProps } from './CheckoutFront'
import AiCopy from './AiCopy'
import AiTerminal from './AiTerminal'
import AiWays from './AiWays'
import { AI_CODE, AI_HEAD, AI_LEFT, AI_LINE, AI_READ } from './copy-ai'
import './front-ai.css'

/** The address inside the line, with a break allowed after each slash so a phone never cuts it mid-word. */
function Breakable({ url }: { url: string }) {
  const parts = url.split(/(?<=\/)(?=[^/])/)
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 ? <wbr /> : null}
        </span>
      ))}
    </>
  )
}

export default function FrontAi({ stocks }: FrontSeatProps) {
  return (
    <section className="hf-sec" id="front-ai" data-front-seat="front-ai" data-stocks={stocks ? 'on' : 'off'}>
      <div className="hf-wrap hfa">
        <p className="hf-label mono">{AI_HEAD.label}</p>
        <h2 className="hf-h2">{AI_HEAD.h2}</h2>
        <p className="hf-lede">{AI_HEAD.lede}</p>

        {/* The line itself: the section's one hero object and its one primary action. */}
        <div className="hfa-line sk-card">
          <div className="hfa-line__main">
            <p className="hfa-line__label mono">{AI_LINE.label}</p>
            <p className="hfa-line__text mono" data-front-ai-line>
              {AI_LINE.before}
              <span className="hfa-line__url">
                <Breakable url={AI_LINE.url} />
              </span>
              {AI_LINE.after}
            </p>
          </div>
          <AiCopy text={AI_LINE.text} label={AI_LINE.copy} className="sk-btn hfa-line__copy" journey="Front AI: copy the line" />
        </div>
        <p className="hfa-fine">
          {AI_LINE.fine}{' '}
          <a className="hfa-link mono" href={AI_LINE.path} data-journey="Front AI: install file">
            {AI_LINE.path}
          </a>
        </p>

        <div className="hfa-grid">
          <AiTerminal />
          <div className="hfa-side">
            <AiWays />
            <div className="hfa-left">
              <p className="hfa-left__label mono">{AI_LEFT.label}</p>
              <ol className="hfa-left__list">
                {AI_LEFT.items.map((item, i) => (
                  <li key={item}>
                    <span className="hfa-left__n mono" aria-hidden>
                      {i + 1}
                    </span>
                    {item}
                  </li>
                ))}
              </ol>
              <a className="hfa-link hfa-left__link" href={AI_LEFT.href} data-journey="Front AI: to open an account">
                {AI_LEFT.link} <span aria-hidden>↑</span>
              </a>
            </div>
          </div>
        </div>

        <div className="hfa-read">
          <div className="hfa-read__words">
            <p className="hfa-read__label mono">{AI_READ.label}</p>
            <h3 className="hfa-read__h3">{AI_READ.h3}</h3>
            <p className="hfa-read__body">{AI_READ.body}</p>
            <LandingLink className="hfa-door" href={AI_READ.href} prefetch={false} data-journey="Front AI: the reference">
              {AI_READ.door} <span aria-hidden>→</span>
            </LandingLink>
          </div>
          <div className="hfa-code">
            <div className="hfa-code__bar mono">
              <span>{AI_READ.fine}</span>
              <AiCopy text={AI_CODE} label={AI_READ.copy} className="hfa-copy--line" journey="Front AI: copy the two calls" />
            </div>
            <pre className="mono" tabIndex={0} aria-label="The order call and the webhook check">
              {AI_CODE.split('\n').map((line, i) => (
                <span key={i} className={line.startsWith('//') ? 'hfa-code__c' : undefined}>
                  {line}
                  {'\n'}
                </span>
              ))}
            </pre>
          </div>
        </div>
      </div>
    </section>
  )
}
