#!/usr/bin/env node
// drawever: Drawever's AI tools from the terminal, and an MCP server (drawever mcp). https://www.drawever.com/docs?section=cli
const major = Number(process.versions.node.split('.')[0]);
if (major < 18) {
  process.stderr.write(`drawever needs Node.js 18 or newer (this is ${process.versions.node}).\n`);
  process.exit(1);
}
// `drawever tools | head` closes the pipe early: that's fine
process.stdout.on('error', (err) => { if (err.code === 'EPIPE') process.exit(0); throw err; });

const { main } = await import('../src/cli.js');
const code = await main(process.argv.slice(2));
if (code !== null && code !== undefined) process.exitCode = code;
