import type {
  IProcessorHostModule,
  ProcessorRecord,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";

export const processorFactory = async (module: IProcessorHostModule) => {
  const { processorFactoryBuilders } =
    module.processorApp === "connect"
      ? await import("./connect.js")
      : await import("./switchboard.js");

  const factories = await Promise.all(
    processorFactoryBuilders.map((buildFactory) => buildFactory(module)),
  );

  return async (driveHeader: PHDocumentHeader): Promise<ProcessorRecord[]> => {
    const processors: ProcessorRecord[] = [];
    for (const factory of factories) {
      processors.push(...(await factory(driveHeader)));
    }
    return processors;
  };
};
