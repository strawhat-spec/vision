import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
const code=readFileSync(new URL('./index.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0].split('\ninit()')[0]
await vm.runInNewContext(code+'\n(async()=>{'+"let p=new Uint8ClampedArray(16);assert.equal(edges(p,2,2,12).count,0)\np.fill(255,12);assert.equal(edges(p,2,2,12).count,1)" +'})()', {assert,crypto:globalThis.crypto,TextEncoder})
console.log('vision core tests passed')
