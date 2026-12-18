const { app, BrowserWindow, dialog } = require('electron');
const fs = require('fs');
const path = require('path');

let server;

async function start() {
  const dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  process.env.MSC_MUSIC_DATA_DIR = dataDir;
  if (app.isPackaged) process.env.MSC_MUSIC_BLANK_PATH = path.join(process.resourcesPath, 'blank.png');

  server = require('./server');
  await new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(0, '127.0.0.1');
  });

  const window = new BrowserWindow({
    title: 'MWC/MSC CD Music Downloader',
    width: 1100,
    height: 900,
    minWidth: 900,
    minHeight: 700,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await window.loadURL(`http://127.0.0.1:${server.address().port}`);
}

app.setAppUserModelId('com.mscmusic.downloader');
app.whenReady().then(start).catch((error) => {
  dialog.showErrorBox('MWC/MSC CD Music Downloader', error.message);
  app.quit();
});

app.on('before-quit', () => {
  if (server && server.listening) server.close();
});

app.on('window-all-closed', () => app.quit());
