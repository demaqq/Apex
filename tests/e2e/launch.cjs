/** Shared browser launcher. CI installs Chromium with `playwright install`; PW_CHROMIUM can point at a local build. */
const { chromium } = require('playwright')

function launch(options = {}) {
  const { args = [], ...rest } = options
  return chromium.launch({ executablePath: process.env.PW_CHROMIUM || undefined, ...rest, args: ['--no-sandbox', ...args] })
}

module.exports = { launch }
