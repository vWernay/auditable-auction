import { createInterface } from "node:readline"
import { parseArgs } from "node:util"
import { createAccount } from "../auth/accounts.js"
import { pool } from "../db/client.js"

const usage =
  "usage: pnpm --filter api user:create --role auctioneer --email a@b.com --name Name\n" +
  "The password comes from NEW_USER_PASSWORD or is prompted for with no echo."

// Asks for the password without echoing what is typed
function askPassword(): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, terminal: true })
    const write = rl as unknown as { _writeToOutput: (s: string) => void }
    process.stdout.write("Password: ")
    write._writeToOutput = () => {}
    rl.question("", (answer) => {
      rl.close()
      process.stdout.write("\n")
      resolve(answer)
    })
  })
}

const { values } = parseArgs({
  options: {
    role: { type: "string" },
    email: { type: "string" },
    name: { type: "string" },
  },
})

try {
  if (!values.role || !values.email || !values.name) {
    console.error(usage)
    process.exitCode = 1
  } else {
    const password = process.env.NEW_USER_PASSWORD ?? (await askPassword())
    const user = await createAccount({
      name: values.name,
      email: values.email,
      password,
      role: values.role as "auctioneer" | "bidder",
    })
    console.log(`user created: ${user.email} (${user.role})`)
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
} finally {
  await pool.end()
}
