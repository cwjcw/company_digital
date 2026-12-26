import {build} from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
const bundle=await build({configFile:false,plugins:[react()],define:{'process.env.NODE_ENV':'"production"',__BUILD_ID__:'"history"',__KDOS_BUILD_SHA__:'"ce60660"'},
  build:{write:false,cssCodeSplit:false,lib:{entry:'history-entry.tsx',name:'KDOSHistory',formats:['iife']},rollupOptions:{output:{inlineDynamicImports:true}}}});
const pieces=bundle[0].output;
const js=pieces.find(x=>x.type==='chunk').code;
const css=pieces.filter(x=>x.fileName.endsWith('.css')).map(x=>x.source).join('\n');
fs.writeFileSync('../../../runtime.js',js);fs.writeFileSync('../../../runtime.css',css);
