export function latestLts(releases, major) {
  const versions = releases.filter(r => r.lts && /^v\d+\.\d+\.\d+$/.test(r.version)
    && r.version.split('.')[0] === 'v' + major);
  versions.sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  if (!versions.length) throw new Error('No stable LTS release found for Node ' + major);
  return versions[0];
}
