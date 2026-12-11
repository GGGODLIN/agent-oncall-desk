import { createLibrary, defineComponent } from '@openuidev/react-lang'
import { z } from 'zod/v4'

const StatTile = defineComponent({
  name: 'StatTile',
  description: 'A labeled statistic with a short hint explaining the value.',
  props: z.object({ label: z.string(), value: z.number(), hint: z.string() }),
  component: ({ props }) => (
    <article aria-label={props.label}>
      <h2>{props.label}</h2>
      <strong>{props.value}</strong>
      <p>{props.hint}</p>
    </article>
  ),
})

const Screen = defineComponent({
  name: 'Screen',
  description: 'The answer screen containing a few stat tiles.',
  props: z.object({ children: z.array(StatTile.ref) }),
  component: ({ props, renderNode }) => <section aria-label="Demo statistics">{renderNode(props.children)}</section>,
})

export const library = createLibrary({ components: [Screen, StatTile], root: 'Screen' })

export const fixedQuestion = 'How many agent sessions are running right now?'
export const messages = [
  { role: 'system', content: library.prompt({
    preamble: 'Build a small demo answer screen in OpenUI Lang.',
    additionalRules: ['Emit the root Screen first and then define each referenced StatTile on its own line.'],
    examples: ['root = Screen([running, waiting])\nrunning = StatTile("Running", 8, "Demo sessions")\nwaiting = StatTile("Waiting", 2, "Demo sessions awaiting input")'],
  }) },
  { role: 'user', content: `${fixedQuestion} Answer with a few stat tiles using made-up demo numbers.` },
]
