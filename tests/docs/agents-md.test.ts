import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const agentsMd = readFileSync(path.join(process.cwd(), 'AGENTS.md'), 'utf8')

describe('AGENTS.md Environments block (#1224)', () => {
  it('no longer says Playwright is "run in CI, not in a lane"', () => {
    expect(agentsMd).not.toContain('run in CI, not in a lane')
  })

  it('names npm run lane:browser for UI lanes', () => {
    expect(agentsMd).toContain(
      'npx playwright test  # needs the shared local Supabase stack; lanes may run specs against it, never reset or migrate it\n' +
        'npm run lane:browser # UI lanes, before verify: browser self-check, details in docs/agents/lane.md\n'
    )
  })
})
