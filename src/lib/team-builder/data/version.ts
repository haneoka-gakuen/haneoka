export const TEAM_DATA_VERSION = "8";
export const teamDataObject = (server: string, releaseId: string) =>
  `private/team-builder/v${TEAM_DATA_VERSION}/${server}/${releaseId}.json.gz`;
