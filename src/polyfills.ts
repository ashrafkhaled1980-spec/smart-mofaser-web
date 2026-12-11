// Compatibility polyfills for older tablet WebViews and Safari/Chrome engines

(function installCompatibilityPolyfills() {
  if (typeof globalThis === "undefined" && typeof window !== "undefined") {
    (window as unknown as { globalThis: unknown }).globalThis = window;
  }

  if (typeof Object.hasOwn !== "function") {
    Object.defineProperty(Object, "hasOwn", {
      value: function hasOwn(target: object, key: PropertyKey): boolean {
        if (target === null || target === undefined) {
          throw new TypeError("Cannot convert undefined or null to object");
        }
        return Object.prototype.hasOwnProperty.call(Object(target), key);
      },
      configurable: true,
      writable: true,
    });
  }

  if (typeof String.prototype.replaceAll !== "function") {
    Object.defineProperty(String.prototype, "replaceAll", {
      value: function replaceAll(
        this: string,
        searchValue: string | RegExp,
        replaceValue: string | ((substring: string, ...args: unknown[]) => string)
      ): string {
        const str = String(this);
        if (searchValue instanceof RegExp) {
          if (!searchValue.global) {
            throw new TypeError("String.prototype.replaceAll called with a non-global RegExp argument");
          }
          return str.replace(searchValue, replaceValue as never);
        }
        const searchStr = String(searchValue);
        if (searchStr === "") {
          const replacement =
            typeof replaceValue === "function" ? replaceValue("") : String(replaceValue);
          return replacement + str.split("").join(replacement) + replacement;
        }
        if (typeof replaceValue === "function") {
          const parts = str.split(searchStr);
          let out = parts[0];
          for (let i = 1; i < parts.length; i++) {
            const offset = out.length;
            out += replaceValue(searchStr, offset, str) + parts[i];
          }
          return out;
        }
        return str.split(searchStr).join(String(replaceValue));
      },
      configurable: true,
      writable: true,
    });
  }

  if (typeof Array.prototype.at !== "function") {
    Object.defineProperty(Array.prototype, "at", {
      value: function at<T>(this: T[], index: number): T | undefined {
        const len = this.length >>> 0;
        const rel = Math.trunc(index) || 0;
        const k = rel >= 0 ? rel : len + rel;
        if (k < 0 || k >= len) return undefined;
        return this[k];
      },
      configurable: true,
      writable: true,
    });
  }

  if (typeof String.prototype.at !== "function") {
    Object.defineProperty(String.prototype, "at", {
      value: function at(this: string, index: number): string | undefined {
        const str = String(this);
        const len = str.length;
        const rel = Math.trunc(index) || 0;
        const k = rel >= 0 ? rel : len + rel;
        if (k < 0 || k >= len) return undefined;
        return str.charAt(k);
      },
      configurable: true,
      writable: true,
    });
  }

  if (typeof Promise.allSettled !== "function") {
    Promise.allSettled = function allSettled<T extends readonly unknown[] | []>(
      values: T
    ): Promise<{ -readonly [P in keyof T]: PromiseSettledResult<Awaited<T[P]>> }> {
      return Promise.all(
        Array.from(values as Iterable<unknown>).map((item) =>
          Promise.resolve(item).then(
            (value) => ({ status: "fulfilled" as const, value }),
            (reason) => ({ status: "rejected" as const, reason })
          )
        )
      ) as Promise<{ -readonly [P in keyof T]: PromiseSettledResult<Awaited<T[P]>> }>;
    };
  }

  if (typeof Promise.any !== "function") {
    Promise.any = function any<T>(values: Iterable<T | PromiseLike<T>>): Promise<T> {
      const items = Array.from(values);
      if (items.length === 0) {
        return Promise.reject(new Error("All promises were rejected"));
      }
      return new Promise<T>((resolve, reject) => {
        const errors: unknown[] = new Array(items.length);
        let rejectedCount = 0;
        items.forEach((item, idx) => {
          Promise.resolve(item).then(
            (val) => resolve(val),
            (err) => {
              errors[idx] = err;
              rejectedCount += 1;
              if (rejectedCount === items.length) {
                const aggErr = new Error("All promises were rejected") as Error & {
                  errors?: unknown[];
                };
                aggErr.errors = errors;
                reject(aggErr);
              }
            }
          );
        });
      });
    };
  }
})();

export {};
