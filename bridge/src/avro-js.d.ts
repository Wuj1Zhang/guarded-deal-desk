declare module "avro-js" {
  export interface Type {
    fromBuffer(buffer: Buffer): unknown;
    toBuffer(value: unknown): Buffer;
  }
  const avro: { parse(schema: unknown): Type };
  export default avro;
}
