// Types of the static image imports (.webp, .png…). next-env.d.ts, which already brings
// this, is only born on the first build; without this line tsc on a fresh clone fails.
/// <reference types="next/image-types/global" />
