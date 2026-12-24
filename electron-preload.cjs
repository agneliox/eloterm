const { contextBridge } = require('electron')

contextBridge.exposeInMainWorld('terminalStudio', {
  platform: process.platform,
})
