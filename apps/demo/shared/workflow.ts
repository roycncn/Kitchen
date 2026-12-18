import { workflowGraph, workflowModule, type Dish } from '@flow-kitchen/sdk';
export function workflowSource(dish: Dish) {
  return (
    workflowModule(dish) +
    `
// 在 Kitchen 项目根目录运行 npx tsx workflow.ts。受保护的服务用环境变量指定地址和密码。
const base=new URL(process.env.KITCHEN_URL || 'http://127.0.0.1:5173');
const headers:Record<string,string>={'Content-Type':'application/json'};
if(process.env.KITCHEN_PASSWORD){
 if(base.protocol!=='https:'&&!['localhost','127.0.0.1','[::1]'].includes(base.hostname))throw Error('Use HTTPS');
 const login=await fetch(new URL('/login',base),{method:'POST',redirect:'manual',body:new URLSearchParams({password:process.env.KITCHEN_PASSWORD})});
 const token=login.headers.get('set-cookie')?.split(';')[0];
 if(login.status!==303||!token)throw Error('Kitchen login failed');
 headers.Cookie=token;
}
const response = await fetch(new URL('/api/dialog/run',base), {
  method: 'POST',
  headers,redirect:'error',
  body: JSON.stringify({ dish }),
});
if (!response.ok) throw new Error(await response.text());
const run: import('@flow-kitchen/sdk').Run & {events?: unknown[], state?: unknown} = await response.json();
if (run.status === 'failed') throw new Error(run.error);
console.log(JSON.stringify({outputs: run.outputs, events: run.events, state: run.state}, null, 2));`
  );
}

export function workflowContext(dish: Dish) {
  const { version, ...graph } = workflowGraph(dish);
  return { version, 'workflow.ts': workflowSource(dish), graph };
}
