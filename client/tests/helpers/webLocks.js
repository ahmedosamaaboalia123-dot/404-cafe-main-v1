// A keyed mutual-exclusion test double for jsdom, which has no Web Locks API.
export function installMockWebLocks() {
  const previous=Object.getOwnPropertyDescriptor(navigator,"locks");
  const held=new Set();
  Object.defineProperty(navigator,"locks",{configurable:true,value:{
    async request(name,options,callback) {
      if(held.has(name)) return callback(null);
      held.add(name);
      try { return await callback({name,mode:"exclusive"}); }
      finally {held.delete(name);}
    }
  }});
  return ()=>{if(previous) Object.defineProperty(navigator,"locks",previous);else delete navigator.locks;};
}
