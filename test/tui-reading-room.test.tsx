import { expect, test } from 'bun:test'
import React from 'react'
import { render } from 'ink-testing-library'
import { App } from '../src/tui/App'
import { IndexDb } from '../src/core/db'
import { DEFAULT_CONFIG } from '../src/config'
import type { PickerRestore } from '../src/tui/state'

test('a changed layout preserves active search and selection across resize and refresh', async () => {
  const db = IndexDb.open(':memory:')
  const ref = { uid:'claude:a', client:'claude', nativeId:'a', cwd:'/p', gitBranch:'main',
    title:'Needle '+ '海'.repeat(90), startedAt:1, endedAt:2, turns:2, parentNativeId:null,
    tier:'resume' as const, origin:'manifest' as const, sourcePaths:[], fingerprint:'' }
  db.upsertRef(ref)
  db.upsertDoc({ref,prompts:['fix needle'], prose:['reply text'],files:['src/main.ts'],truncated:false})
  let saved: PickerRestore | undefined
  const picker = (columns:number, initialState?:PickerRestore) => <App db={db} cfg={DEFAULT_CONFIG} adapters={[]}
    cwd="/p" now={3} rows={24} columns={columns} onExec={()=>{}} onReindex={()=>{}}
    onStateChange={state=>{saved=state}} initialState={initialState}/>
  const wait = () => new Promise(resolve=>setTimeout(resolve,50))
  const view=render(picker(140))
  try {
    await wait()
    view.stdin.write('needle')
    await wait()
    view.stdin.write('\x13')
    await wait()
    const frame=view.lastFrame()!
    expect(frame).not.toContain('this week')
    expect(frame).toContain('reply text')
    expect(frame).toContain('src/main.ts')
    expect(frame).toMatch(/▌ .*Needle/u)
    for(const line of frame.split('\n')) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(140)
    for(const input of ['\x0b','hide projects','\r']){
      view.stdin.write(input)
      await wait()
    }
    for (const width of [80,140]) {
      view.rerender(picker(width))
      await wait()
      expect(view.lastFrame()).not.toContain('PROJECTS')
      expect(view.lastFrame()).toContain('reply text')
    }
    view.stdin.write('\x12')
    await wait()
    expect(saved).toMatchObject({layout:{projects:false,stats:false},text:'needle',selectedUid:ref.uid})
    const restored=render(picker(140,saved))
    await wait()
    expect(restored.lastFrame()).not.toContain('PROJECTS')
    expect(restored.lastFrame()).not.toContain('this week')
    restored.unmount()
  } finally { view.unmount(); db.close() }
})
