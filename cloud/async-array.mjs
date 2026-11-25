// Sequential callbacks preserve transaction ordering and avoid unawaited DB work.
export async function asyncMap(values,fn){const output=[];let i=0;for(const value of values)output.push(await fn(value,i++,values));return output;}
export async function asyncFilter(values,fn){const output=[];let i=0;for(const value of values)if(await fn(value,i++,values))output.push(value);return output;}
export async function asyncSome(values,fn){let i=0;for(const value of values)if(await fn(value,i++,values))return true;return false;}
export async function asyncFind(values,fn){let i=0;for(const value of values)if(await fn(value,i++,values))return value;}
export async function asyncForEach(values,fn){let i=0;for(const value of values)await fn(value,i++,values);}
