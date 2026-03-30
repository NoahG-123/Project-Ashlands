const { app, BrowserWindow, globalShortcut, ipcMain } = require('electron');
const path = require('path');

let mainWindow;
let isVisible = true;

function createWindow() {
  mainWindow = new BrowserWindow({
    fullscreen: true,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Start in click-through mode — mouse events pass through to desktop
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function toggleVisibility() {
  if (!mainWindow) return;
  isVisible = !isVisible;
  if (isVisible) {
    mainWindow.showInactive();
  } else {
    mainWindow.hide();
  }
}

app.whenReady().then(() => {
  createWindow();

  // Ctrl+Shift+Space toggles overlay
  globalShortcut.register('CommandOrControl+Shift+Space', () => {
    toggleVisibility();
  });
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  app.quit();
});

// Renderer tells us when mouse enters/leaves an interactive element
// so we can toggle click-through accordingly
ipcMain.on('set-ignore-mouse', (_event, ignore) => {
  if (!mainWindow) return;
  if (ignore) {
    mainWindow.setIgnoreMouseEvents(true, { forward: true });
  } else {
    mainWindow.setIgnoreMouseEvents(false);
  }
});

// Renderer requests hide (Escape key)
ipcMain.on('hide-overlay', () => {
  if (!mainWindow) return;
  isVisible = false;
  mainWindow.hide();
});
