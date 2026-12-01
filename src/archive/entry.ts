import { type FileEntry, Reader, Uint8ArrayWriter, ZipReader, getMimeType } from '@zip.js/zip.js';
import { checkPassword, requestPassword } from './password';

export class Path {
    readonly #path: string;
    readonly stem: string;
    readonly name: string;
    readonly extension: string;
    readonly parents: readonly string[];

    constructor(path: string) {
        const components = path.split('/');
        const name = components.pop()!;
        const [stem, extension] = splitFileName(name);
        this.#path = path;
        this.name = name;
        this.stem = stem;
        this.extension = extension;
        this.parents = components;
    }

    /**
     * Part before the path's name.
     */
    get prefix(): string {
        return this.#path.slice(0, this.#path.length - this.name.length);
    }

    /**
     * Compare entries path using their prefix, with the order:
     *
     * 1. By prefix: Compares the entries parents.
     * 2. By depth: For entries sharing a prefix. Deeper entries later.
     * 3. By stem: Entries with the same prefix and depth (same directory).
     * 4. By extension: When all other comparisons are equal.
     *
     * Returns:
     *
     *  `<0` when `self < other`
     *   `0` when `self == other`
     *  `>0` when `self > other`
     */
    compare(other: Path): number {
        let sharedParents = 0;
        let lastParentCmp = this.parents.length - other.parents.length;
        for (let i = 0; i < this.parents.length && i < other.parents.length; i++) {
            lastParentCmp = naturalCompare(this.parents[i], other.parents[i]);
            if (lastParentCmp !== 0) {
                break;
            }
            sharedParents++;
        }
        if (this.parents.length === sharedParents && other.parents.length === sharedParents) {
            const result = naturalCompare(this.stem, other.stem);
            return result === 0 ? naturalCompare(this.extension, other.extension) : result;
        } else if (this.parents.length === sharedParents) {
            return -1;
        } else if (other.parents.length === sharedParents) {
            return 1;
        } else {
            return lastParentCmp;
        }
    }

    toString(): string {
        return this.#path;
    }
}

/**
 * Split a file name into the stem (part before the extension) and
 * its file extension (includes '.').
 *
 *  ```js
 * splitFileName('file.zip')    // ['file', '.zip']
 * splitFileName('file.tar.gz') // ['file.tar', '.gz']
 * splitFileName('LICENSE')     // ['LICENSE', '']
 * splitFileName('.gitignore')  // ['.gitignore', '']
 *  ```
 */
function splitFileName(name: string): [string, string] {
    const index = name.lastIndexOf('.');
    if (index === -1 || index === 0) {
        return [name, ''];
    }
    const stem = name.slice(0, index);
    const ext = name.slice(index);
    return [stem, ext];
}

function naturalCompare(s1: string, s2: string): number {
    return s1.localeCompare(s2, undefined, { numeric: true });
}

const TEXT_CHARS_SET = new Uint8Array(256);
TEXT_CHARS_SET.fill(1, 7, 14);
TEXT_CHARS_SET[27] = 1;
TEXT_CHARS_SET.fill(1, 0x20, 0x7f);
TEXT_CHARS_SET.fill(1, 0x80, 0x100);

// Based on https://github.com/pre-commit/identify/blob/9648508bf76863f6e17d1ef5f82886a31fcb8ed7/identify/identify.py#L121-L132
function isPlainText(bytes: Uint8Array): boolean {
    return bytes.subarray(0, 1024).every((byte) => TEXT_CHARS_SET[byte]);
}

export interface EntryData {
    readonly path: Path;
    readonly date: Date;
    readonly content: Blob;
    readonly isText: boolean;
}

export async function getEntriesWithData<T>(
    reader: Reader<T>,
    password?: string,
): Promise<EntryData[] | undefined> {
    const zipReader = new ZipReader(reader, { filenameEncoding: 'utf-8' });
    try {
        const entries: FileEntry[] = [];
        for await (const entry of zipReader.getEntriesGenerator()) {
            if (!entry.directory && !entry.filename.includes('__MACOSX')) {
                entries.push(entry);
            }
        }
        const encryptedEntry = entries.find((entry) => entry.encrypted);
        if (encryptedEntry) {
            if (!(password && (await checkPassword(encryptedEntry, password)))) {
                password = await requestPassword(encryptedEntry);
                // user didn't provide a valid password, abort.
                if (!password) {
                    return;
                }
            }
        }
        const promises = entries.map(async (entry) => {
            const path = new Path(entry.filename);
            const date = entry.lastModDate;
            const mimeType = getMimeType(path.extension);
            const bytes = await entry.getData(new Uint8ArrayWriter(), { password });
            const isText = mimeType.startsWith('text/') || isPlainText(bytes);
            const type =
                mimeType === 'application/octet-stream' && isText ? 'text/plain' : mimeType;
            const content = new Blob([bytes], { type });
            return { content, path, date, isText };
        });
        const entriesWithData = await Promise.all(promises);
        return entriesWithData;
    } finally {
        await zipReader.close();
    }
}
