import {
  addReportImages,
  arrangeReportImages,
  listReportImages,
  removeReportImage,
} from "@/lib/clinical/report-images/report-images-service";
import { REPORT_TEST_JPEG } from "@/test/fixtures/report-images";
import { PROBE_CLIENT_META as META } from "../service-probe";
import type { ServiceProbe } from "../service-probe";

/** Report images (spec 04, ticket 19): a clinic never reads, arranges or removes another's report images. */
export const REPORT_IMAGE_PROBES: readonly ServiceProbe[] = [
  {
    operation: listReportImages,
    scenario: "lists the images of the other clinic's record",
    expect: "notFound",
    run: (w) => listReportImages(w.scope, w.actors.doctor, w.target.clinicalRecordId, META),
  },
  {
    operation: addReportImages,
    scenario: "adds an image to the other clinic's record",
    expect: "notFound",
    run: (w) =>
      addReportImages(
        w.scope,
        w.actors.doctor,
        w.target.clinicalRecordId,
        [{ fileName: "sonda.jpg", mimeType: "image/jpeg", data: REPORT_TEST_JPEG }],
        META,
      ),
  },
  {
    operation: arrangeReportImages,
    scenario: "arranges the images of the other clinic's record",
    expect: "notFound",
    run: (w) =>
      arrangeReportImages(
        w.scope,
        w.actors.doctor,
        w.target.clinicalRecordId,
        { images: [] },
        META,
      ),
  },
  {
    operation: removeReportImage,
    scenario: "removes an image of the other clinic's record",
    expect: "notFound",
    run: (w) =>
      removeReportImage(
        w.scope,
        w.actors.doctor,
        w.target.clinicalRecordId,
        w.target.reportImageId,
        META,
      ),
  },
];
