import { SINK_REPOSITORY } from '@sink/shared';

/**
 * Whether Sink runs from a released image. The image can't say it: a release builds nothing, it only gives a checked
 * image of `edge` two more names (docs/RELEASES.md). So the compose file says by which name it took the image
 * (SINK_IMAGE_NAME), and only the Release button gives out `latest` and the version's number. Any other name, or none
 * (an older compose file, a development copy), is not known to be a release.
 */
export function isReleasedImage(imageName: string | undefined, version: string): boolean {
  const ours = `ghcr.io/${SINK_REPOSITORY.toLowerCase()}`;
  return imageName === `${ours}:latest` || imageName === `${ours}:${version}`;
}
