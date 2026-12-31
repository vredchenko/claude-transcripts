import { describe, expect, test } from "bun:test";
import { serveEnv } from "./serve";

const INSTANCE = { WEBAPI_PORT: "7700", WEBAPI_HOST: "127.0.0.1", MEILI_HOST: "http://a" };

describe("serveEnv", () => {
  test("runs on the instance's own settings", () => {
    expect(serveEnv(INSTANCE, {})).toMatchObject(INSTANCE);
  });

  test("the environment beats the instance file, and a flag beats both", () => {
    const env = serveEnv(INSTANCE, { MEILI_HOST: "http://b", WEBAPI_PORT: "7800" }, { port: "1" });
    expect(env).toMatchObject({ MEILI_HOST: "http://b", WEBAPI_PORT: "1" });
  });

  test("leaves its inputs alone", () => {
    const processEnv = {};
    serveEnv(INSTANCE, processEnv, { host: "::1" });
    expect(processEnv).toEqual({});
    expect(INSTANCE.WEBAPI_HOST).toBe("127.0.0.1");
  });
});
