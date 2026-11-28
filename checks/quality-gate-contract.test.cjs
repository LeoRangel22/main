const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib');
const {assessBuffer,check}=require('../scripts/check-public-performance.cjs');
test('byte budget accepts equality and rejects growth independently in raw and gzip bytes',()=>{const bytes=Buffer.from('synthetic content');const gzip=zlib.gzipSync(bytes,{level:9}).length;assert.equal(assessBuffer(bytes,{maxRawBytes:bytes.length,maxGzipBytes:gzip}).pass,true);assert.equal(assessBuffer(bytes,{maxRawBytes:bytes.length-1,maxGzipBytes:gzip}).pass,false);assert.equal(assessBuffer(bytes,{maxRawBytes:bytes.length,maxGzipBytes:gzip-1}).pass,false);});
test('budget rejects missing assets, traversal and invalid limits without silently skipping a check',()=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'events-quality-'));try{assert.throws(()=>check(root,{assets:[{path:'../elsewhere',maxRawBytes:1,maxGzipBytes:1}]}),/INVALID_BUDGET_PATH/);assert.throws(()=>check(root,{assets:[{path:'asset.js',maxRawBytes:NaN,maxGzipBytes:1}]}),/INVALID_BYTE_BUDGET/);assert.throws(()=>check(root,{assets:[{path:'missing.js',maxRawBytes:1,maxGzipBytes:1}]}),/ENOENT/);}finally{fs.rmdirSync(root);}});
function assertQualityWorkflow(workflow){
 assert.match(workflow,/needs: \[test, database, quality\]/);
 const section=workflow.slice(workflow.indexOf('  quality:'),workflow.indexOf('  deploy:'));
 assert.match(section,/node scripts\/check-public-performance.cjs/);
 assert.match(section,/browser: \[chromium, firefox, webkit\]/);
 assert.match(section,/fail-fast: false/);
 assert.ok(section.includes('playwright install --with-deps ${{ matrix.browser }}'));
 assert.ok(section.includes('playwright test --config=playwright.quality.config.cjs --project=${{ matrix.browser }}'));
 assert.ok(!/continue-on-error|--grep|--pass-with-no-tests|secrets\.|contents: write/.test(section));
 assert.ok(section.includes('synthetic-quality-evidence-${{ matrix.browser }}'));
}
test('deploy waits for every isolated browser matrix and byte-budget gate without new credentials',()=>{
 assertQualityWorkflow(fs.readFileSync('.github/workflows/deploy-pages.yml','utf8'));
 const config=fs.readFileSync('playwright.quality.config.cjs','utf8');
 assert.match(config,/\['chromium','firefox','webkit'\]/);assert.match(config,/retries:0/);assert.match(config,/reuseExistingServer:false/);
});
test('quality contract rejects missing browser coverage, ignored failures and lost deployment dependency',()=>{
 const workflow=fs.readFileSync('.github/workflows/deploy-pages.yml','utf8');
 for(const [from,to]of [
  ['browser: [chromium, firefox, webkit]','browser: [chromium, firefox]'],
  ['fail-fast: false','fail-fast: true'],
  ['needs: [test, database, quality]','needs: [test, database]'],
  ['--project=${{ matrix.browser }}','--grep=some-tests'],
  ['timeout-minutes: 12','timeout-minutes: 12\n    continue-on-error: true'],
  ['playwright install --with-deps ${{ matrix.browser }}','playwright install --with-deps chromium']
 ]){assert.ok(workflow.includes(from));assert.throws(()=>assertQualityWorkflow(workflow.replace(from,to)));}
});
