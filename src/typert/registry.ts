export class TypertRegistry {
  private readonly schemas = new Map<string, unknown>();

  register<T>(key: string, schema: T): () => void {
    if (this.schemas.has(key)) {
      throw new Error(`Schema already registered: ${key}`);
    }

    this.schemas.set(key, schema);
    return () => this.schemas.delete(key);
  }

  get<T>(key: string): T | undefined {
    return this.schemas.get(key) as T | undefined;
  }

  resolve<T>(key: string): T {
    const schema = this.get<T>(key);
    if (schema === undefined) {
      throw new Error(`Unknown schema: ${key}`);
    }
    return schema;
  }

  keys(): string[] {
    return [...this.schemas.keys()];
  }
}
