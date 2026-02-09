const { app, BrowserWindow, dialog, ipcMain } = require("electron");
const fs = require("fs/promises");
const path = require("path");

function createWindow() {
  const window = new BrowserWindow({
    width: 1640,
    height: 980,
    minWidth: 1240,
    minHeight: 760,
    title: "Scratch Python Studio - Electron",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  window.loadFile(path.join(__dirname, "src", "index.html"));
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("file:open-text", async (_event, options) => {
  const openOptions = {
    title: options?.title || "Open File",
    filters: options?.filters || [{ name: "All Files", extensions: ["*"] }],
    properties: ["openFile"]
  };

  const result = await dialog.showOpenDialog(openOptions);
  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const filePath = result.filePaths[0];
  const text = await fs.readFile(filePath, "utf-8");
  return { filePath, text };
});

ipcMain.handle("file:save-text", async (_event, options) => {
  const saveOptions = {
    title: options?.title || "Save File",
    defaultPath: options?.defaultPath,
    filters: options?.filters || [{ name: "All Files", extensions: ["*"] }]
  };

  const result = await dialog.showSaveDialog(saveOptions);
  if (result.canceled || !result.filePath) {
    return null;
  }

  await fs.writeFile(result.filePath, String(options?.text ?? ""), "utf-8");
  return { filePath: result.filePath };
});
