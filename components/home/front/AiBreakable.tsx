// Text that holds a web address, with a line break allowed after each slash of the address, so a narrow box breaks
// it between path parts and never mid-word. Selecting and copying it still gives the plain text. Used by the
// "Add it with AI" seat (./FrontAi, ./AiWays); it has no state, so a server or a client component may draw it.

import { Fragment } from 'react'

export default function AiBreakable({ text }: { text: string }) {
  // Cut after a slash that is followed by something other than a slash ("https://" stays whole).
  const parts = text.split(/(?<=\/)(?=[^/\s])/)
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {part}
          {i < parts.length - 1 ? <wbr /> : null}
        </Fragment>
      ))}
    </>
  )
}
