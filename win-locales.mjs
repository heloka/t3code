import {registerHooks} from "node:module";
import {readFileSync} from "node:fs";
registerHooks({load(url,context,next){
 if(url.endsWith("/scripts/build-desktop-artifact.ts")){
 const source=readFileSync(new URL(url),"utf8").replace('    yield* validateWindowsPackagedPayload({',`    const generated = path.join(stageDistDir,"win-unpacked","resources","server-compile-cache");
    if(yield* fs.exists(generated)) yield* fs.rename(generated,path.join(stageAppDir,"server-compile-cache"));
    yield* validateWindowsPackagedPayload({`);
 return {format:"module-typescript",source,shortCircuit:true}
 }
 return next(url,context)
}});
