// @vitest-environment node
import { readdirSync,readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { describe,expect,it } from "vitest";

describe("G09 persistent credential boundary",()=>{
  it("does not read or write employee bearer tokens through web storage anywhere in application source",()=>{
    const root=fileURLToPath(new URL("../src",import.meta.url));
    const files=[];
    function walk(dir){for(const e of readdirSync(dir,{withFileTypes:true})){const p=join(dir,e.name);if(e.isDirectory())walk(p);else if(/\.[jt]sx?$/.test(e.name))files.push(p);}}
    walk(root);
    const violations=[];
    for(const path of files){
      const source=readFileSync(path,"utf8");
      if (/(?:localStorage|sessionStorage)\s*\.\s*(?:getItem|setItem)\s*\(\s*(?:appConfig\s*\.\s*(?:tokenKey|refreshTokenKey)|["'](?:access_token|refresh_token|auth_session)["'])/g.test(source))violations.push(path.slice(root.length));
    }
    expect(violations).toEqual([]);
  });
});
