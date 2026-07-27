'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lens', {
  // Window controls
  getBounds: () => ipcRenderer.invoke('lens:getBounds'),
  setBounds: (bounds) => ipcRenderer.invoke('lens:setBounds', bounds),
  minimize: () => ipcRenderer.invoke('lens:minimize'),
  close: () => ipcRenderer.invoke('lens:close'),
  setIgnoreMouse: (ignore) => ipcRenderer.invoke('lens:setIgnoreMouse', ignore),
  setOpacity: (value) => ipcRenderer.invoke('lens:setOpacity', value),
  setContentProtection: (on) => ipcRenderer.invoke('lens:setContentProtection', on),

  // Core pipeline
  capture: (region) => ipcRenderer.invoke('capture:region', region),
  captureSignature: (region) => ipcRenderer.invoke('capture:signature', region),
  ocr: (dataURL) => ipcRenderer.invoke('ocr:image', dataURL),
  ocrStatus: () => ipcRenderer.invoke('ocr:status'),
  translate: (payload) => ipcRenderer.invoke('translate:text', payload),
  translateBatch: (payload) => ipcRenderer.invoke('translate:batch', payload),

  // Events from main
  onMoved: (cb) => ipcRenderer.on('lens:moved', () => cb()),
  onResized: (cb) => ipcRenderer.on('lens:resized', () => cb()),
});
