# SDK releases

1. Run `npm run typecheck`, `npm test`, `npm run test:startup` and `npm pack --dry-run`. Check the files and version. Commit and push the release.
2. Run `npm publish --access public` and finish the registry approval. Check `npm view @arcady/sdk@latest version` against package.json.
3. In a new folder install `npm install @arcady/sdk` from the default registry. Check the installed version and run `npx arcady-check /path/to/world.zip` on a real built game.
4. Only after the clean install works, update downstream packages, examples and release notes. Use npm package names in installation instructions. Keep GitHub links for source and issues.

If npm has accepted a publish but the registry still serves the previous version, wait for propagation. Check the registry before attempting any further publish.
