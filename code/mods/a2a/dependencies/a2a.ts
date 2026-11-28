import {createRequire} from "node:module";
const require=createRequire(new URL("../../../app/package.json",import.meta.url));
export const {ClientFactory,JsonRpcTransportFactory}=require("@a2a-js/sdk/client") as typeof import("@a2a-js/sdk/client");
export const {AgentCard,Role,TaskState,Task}=require("@a2a-js/sdk") as typeof import("@a2a-js/sdk");
export const {JsonRpcTransportHandler,ServerCallContext}=require("@a2a-js/sdk/server") as typeof import("@a2a-js/sdk/server");
export type {Message,SendMessageResult} from "@a2a-js/sdk";
export type Task=import("@a2a-js/sdk").Task;
export type ServerCallContext=import("@a2a-js/sdk/server").ServerCallContext;
export type {A2ARequestHandler} from "@a2a-js/sdk/server";
