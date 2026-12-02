// 화면(렌더러)이 쓸 수 있는 통로를 정해진 채널로만 연다.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const INVOKE = new Set(['app:init', 'engine:get', 'models:list', 'settings:get', 'settings:save', 'files:pick', 'chat:parse', 'run:start', 'run:resume', 'run:survey', 'sites:match', 'sites:save', 'sites:forget', 'rec:start', 'rec:chunk', 'rec:stop', 'run:stop', 'history:list', 'history:get', 'open']);
const EVENTS = new Set(['live', 'run:log', 'run:exit', 'engine', 'splash']);

contextBridge.exposeInMainWorld('wtp', {
  invoke: (channel, ...args) => INVOKE.has(channel) ? ipcRenderer.invoke(channel, ...args) : Promise.reject(new Error(`허용되지 않은 채널: ${channel}`)),
  on: (channel, handler) => { if (EVENTS.has(channel)) ipcRenderer.on(channel, (_e, data) => handler(data)); },
});
