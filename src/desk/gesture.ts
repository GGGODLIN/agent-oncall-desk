// Mutations change the desk, so only a person's click may run them. The OpenUI runtime calls queries and
// mutations through the same tool map, so without this a model could write Query("mark_handled", …) and
// change a session as soon as the answer loads.
let clicksInProgress = 0

export async function runFromClick(run: () => void | Promise<unknown>) {
  clicksInProgress += 1
  try {
    await run()
  } finally {
    clicksInProgress -= 1
  }
}

export const clickInProgress = () => clicksInProgress > 0
