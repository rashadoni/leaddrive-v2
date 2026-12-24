import { createRequire } from "node:module"
const req = createRequire("/home/rashad/projects/leaddrive-v2/.claude/worktrees/festive-kilby-d6186f/package.json")
const ts = req("typescript-eslint"); const globals = (()=>{try{return req("globals")}catch{return null}})()
export default [{ files:["**/*.ts","**/*.tsx"], languageOptions:{ parser: ts.parser, parserOptions:{ ecmaFeatures:{jsx:true} }, globals: globals?{...globals.browser,...globals.node,...globals.es2025,React:"readonly",NodeJS:"readonly",JSX:"readonly",RequestInit:"readonly"}:{} }, rules:{ "no-undef":"error" } }]
