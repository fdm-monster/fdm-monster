import { AppConstants } from "@/server.constants";
import { configureContainer } from "@/container";
import { DITokens } from "@/container.tokens";
import { asFunction, AwilixContainer } from "awilix";
import { AxiosMock } from "../mocks/axios.mock";
import { ServerReleaseService } from "@/services/core/server-release.service";
import nock from "nock";
import githubReleasesResponse from "../api/test-data/github-releases-server-feb-2022.data.json";

let container: AwilixContainer;
let service: ServerReleaseService;

beforeAll(async () => {
  process.env[AppConstants.GITHUB_PAT] = "fake-github-token";
  container = configureContainer();
  container.register(DITokens.httpClientFactory, asFunction(() => AxiosMock).singleton());

  service = container.resolve(DITokens.serverReleaseService);
});

describe(ServerReleaseService.name, () => {
  const v1 = "1.0.0";
  it("should know process version", () => {
    expect(process.env[AppConstants.VERSION_KEY]).toEqual(v1);
    expect(container.resolve(DITokens.serverVersion)).toEqual(v1);
  });

  it("should return github releases", async () => {
    const releasesScope = nock("https://api.github.com")
      .get("/repos/fdm-monster/fdm-monster/releases")
      .reply(200, githubReleasesResponse);

    const latestScope = nock("https://api.github.com")
      .get("/repos/fdm-monster/fdm-monster/releases/latest")
      .reply(200, githubReleasesResponse[0]);      

    await service.syncLatestRelease();
    expect(service.getState()).toMatchObject({
      airGapped: false,
      installedRelease: {
        tag_name: "1.0.0",
      },
      installedReleaseFound: true,
      serverVersion: v1,
      updateAvailable: true,
      synced: true,
    });
    expect(service.getState().latestRelease).toMatchObject({
      tag_name: "v1.1.1-rc1",
    });

    expect(releasesScope.isDone()).toBe(true);
    expect(latestScope.isDone()).toBe(true);
  });

  it("should log server version", () => {
    service.logServerVersionState();
  });
});
