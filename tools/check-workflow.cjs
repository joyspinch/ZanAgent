// Standalone checker for authors of workflow generators. No browser, project or model required.
'use strict';
const fs=require('node:fs');
const W=require('../web/zan-workflow.js');
function check(document,values) {
  if (typeof document!=='string' || document.length>60000) throw Error('工作流超过 60,000 字符');
  const recipe=JSON.parse(document.replace(/^\uFEFF/,''));
  const variables=W.variables(recipe);
  if (values===undefined) values=Object.fromEntries(variables.map(k=>[k,'example.zan']));
  if (!values || typeof values!=='object' || Array.isArray(values)) throw Error('参数文件应为 JSON 对象');
  for(const key of Object.keys(values)) if(!variables.includes(key)) throw Error('参数文件存在未使用的字段');
  const {steps}=W.compile(recipe,values);
  return {version:recipe.version,variables,operations:steps.map(step=>step.op),
    edits:steps.flatMap((step,i)=>W.tools[step.op].edit?[i+1]:[])};
}
module.exports=check;
if (require.main===module) {
  const [file,params,...extra]=process.argv.slice(2);
  if (!file || extra.length) {
    console.error('node tools/check-workflow.cjs <workflow.json> [values.json]');
    process.exitCode=2;
  } else {
    try {
      const values=params?JSON.parse(fs.readFileSync(params,'utf8').replace(/^\uFEFF/,'')):undefined;
      const result=check(fs.readFileSync(file,'utf8'),values);
      console.log(JSON.stringify({...result,parametersChecked:Boolean(params)}));
    } catch(error) {
      console.error(error instanceof SyntaxError?'JSON 格式错误，请检查输入文件':error.message);
      process.exitCode=1;
    }
  }
}
