process.on('message', (message) => {
  if (message?.type === 'shutdown') process.exit(0)
})
console.log('fixture booting')
console.log(`host execArgv: ${JSON.stringify(process.execArgv)}`)
console.log(`host arguments: ${JSON.stringify(process.argv.slice(2))}`)
console.log('dsh web: http://127.0.0.1:45678')
