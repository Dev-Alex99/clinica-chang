import type { GrowthIndicator, GrowthReference, GrowthSex } from "./who-growth";

/**
 * Values copied from the WHO published expanded tables (not from the L, M and S columns the
 * calculator reads): the SD columns of the z-score tables and the P columns of the percentile
 * tables. For the 2007 reference (monthly rows) `ageDays` is the whole day nearest the month
 * (61 mo = 1857 d, 64 mo = 1948 d exactly, 120 mo = 3652 d, 228 mo = 6939 d).
 *
 * `sd` = [SD4neg, SD3neg, SD2neg, SD0, SD2, SD3, SD4]; `p` = [P3, P15, P50, P85, P97].
 */
export interface PublishedWhoRow {
  indicator: GrowthIndicator;
  sex: GrowthSex;
  reference: GrowthReference;
  row: string;
  ageDays: number;
  sd: readonly [number, number, number, number, number, number, number];
  p: readonly [number, number, number, number, number];
}

export const PUBLISHED_WHO_ROWS: readonly PublishedWhoRow[] = [
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [1.701, 2.08, 2.459, 3.346, 4.419, 5.031, 5.642], p: [2.507, 2.865, 3.346, 3.878, 4.35] },
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [7.59, 8.63, 9.67, 12.148, 15.272, 17.128, 18.984], p: [9.802, 10.793, 12.148, 13.677, 15.065] },
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [7.593, 8.634, 9.675, 12.155, 15.281, 17.139, 18.996], p: [9.807, 10.798, 12.155, 13.684, 15.074] },
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [10.671, 12.369, 14.067, 18.335, 24.163, 27.861, 31.56], p: [14.287, 15.962, 18.335, 21.124, 23.761] },
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [10.742, 12.459, 14.175, 18.497, 24.411, 28.171, 31.931], p: [14.398, 16.092, 18.497, 21.325, 24.002] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [42.312, 44.205, 46.098, 49.884, 53.67, 55.564, 57.457], p: [46.324, 47.922, 49.884, 51.846, 53.445] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [75.583, 78.638, 81.693, 87.802, 93.911, 96.966, 100.02], p: [82.057, 84.636, 87.802, 90.968, 93.547] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [74.904, 77.961, 81.017, 87.13, 93.243, 96.3, 99.356], p: [81.382, 83.962, 87.13, 90.298, 92.879] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [91.425, 96.058, 100.692, 109.959, 119.227, 123.86, 128.494], p: [101.244, 105.157, 109.959, 114.762, 118.674] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [91.819, 96.488, 101.158, 110.497, 119.836, 124.506, 129.175], p: [101.714, 105.657, 110.497, 115.337, 119.279] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [9.235, 10.184, 11.133, 13.407, 16.326, 18.1, 19.874], p: [11.254, 12.16, 13.407, 14.826, 16.13] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [11.759, 12.664, 13.57, 15.736, 18.536, 20.26, 21.983], p: [13.685, 14.547, 15.736, 17.093, 18.347] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [11.952, 12.879, 13.806, 16.019, 18.868, 20.615, 22.362], p: [13.924, 14.806, 16.019, 17.401, 18.676] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [11.011, 11.95, 12.89, 15.192, 18.285, 20.256, 22.226], p: [13.01, 13.919, 15.192, 16.674, 18.072] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [11.007, 11.943, 12.88, 15.184, 18.304, 20.307, 22.311], p: [13.0, 13.909, 15.184, 16.675, 18.088] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [29.381, 30.651, 31.921, 34.462, 37.002, 38.273, 39.543], p: [32.073, 33.145, 34.462, 35.778, 36.851] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [42.805, 44.166, 45.527, 48.249, 50.972, 52.333, 53.694], p: [45.689, 46.839, 48.249, 49.66, 50.809] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [42.809, 44.17, 45.531, 48.254, 50.976, 52.337, 53.699], p: [45.693, 46.843, 48.254, 49.664, 50.814] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [44.76, 46.255, 47.749, 50.737, 53.726, 55.22, 56.714], p: [47.927, 49.189, 50.737, 52.286, 53.548] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "MALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [44.788, 46.285, 47.781, 50.775, 53.769, 55.266, 56.763], p: [47.96, 49.224, 50.775, 52.327, 53.59] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [1.671, 2.033, 2.395, 3.232, 4.23, 4.793, 5.356], p: [2.44, 2.779, 3.232, 3.729, 4.166] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [7.094, 8.064, 9.033, 11.474, 14.841, 17.008, 19.175], p: [9.159, 10.115, 11.474, 13.079, 14.607] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [7.098, 8.068, 9.039, 11.481, 14.85, 17.019, 19.188], p: [9.164, 10.121, 11.481, 13.087, 14.616] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [10.364, 12.053, 13.742, 18.218, 24.914, 29.545, 34.176], p: [13.964, 15.687, 18.218, 21.334, 24.429] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [10.436, 12.145, 13.854, 18.389, 25.19, 29.903, 34.616], p: [14.079, 15.823, 18.389, 21.552, 24.697] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [41.697, 43.56, 45.422, 49.148, 52.873, 54.736, 56.598], p: [45.644, 47.217, 49.148, 51.078, 52.651] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [73.499, 76.725, 79.95, 86.401, 92.851, 96.077, 99.302], p: [80.335, 83.058, 86.401, 89.744, 92.467] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [72.822, 76.049, 79.276, 85.73, 92.184, 95.411, 98.637], p: [79.661, 82.385, 85.73, 89.074, 91.799] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [90.398, 95.153, 99.908, 109.419, 118.93, 123.685, 128.44], p: [100.475, 104.49, 109.419, 114.347, 118.363] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [90.771, 95.562, 100.353, 109.935, 119.517, 124.308, 129.099], p: [100.924, 104.97, 109.935, 114.901, 118.946] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [9.154, 10.122, 11.091, 13.336, 16.071, 17.657, 19.242], p: [11.213, 12.118, 13.336, 14.686, 15.892] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [11.181, 12.137, 13.092, 15.405, 18.449, 20.349, 22.248], p: [13.214, 14.132, 15.405, 16.873, 18.241] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [11.408, 12.379, 13.349, 15.688, 18.74, 20.631, 22.521], p: [13.473, 14.402, 15.688, 17.163, 18.533] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [10.597, 11.642, 12.687, 15.275, 18.798, 21.063, 23.327], p: [12.821, 13.84, 15.275, 16.957, 18.554] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [10.587, 11.635, 12.683, 15.28, 18.82, 21.097, 23.374], p: [12.818, 13.84, 15.28, 16.97, 18.574] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 0", ageDays: 0, sd: [29.141, 30.326, 31.51, 33.879, 36.247, 37.432, 38.616], p: [31.651, 32.651, 33.879, 35.106, 36.106] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 730", ageDays: 730, sd: [41.598, 42.993, 44.389, 47.18, 49.971, 51.367, 52.762], p: [44.555, 45.733, 47.18, 48.626, 49.805] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 731", ageDays: 731, sd: [41.604, 42.999, 44.394, 47.184, 49.975, 51.37, 52.765], p: [44.56, 45.738, 47.185, 48.631, 49.809] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1826", ageDays: 1826, sd: [44.231, 45.654, 47.077, 49.922, 52.768, 54.191, 55.614], p: [47.247, 48.448, 49.923, 51.397, 52.598] },
  { indicator: "HEAD_CIRCUMFERENCE_FOR_AGE", sex: "FEMALE", reference: "WHO_CHILD_GROWTH_STANDARDS_2006", row: "day 1856", ageDays: 1856, sd: [44.273, 45.696, 47.119, 49.965, 52.811, 54.234, 55.657], p: [47.289, 48.49, 49.965, 51.44, 52.642] },
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 61", ageDays: 1857, sd: [11.07, 12.718, 14.367, 18.506, 24.165, 27.77, 31.375], p: [14.58, 16.204, 18.506, 21.212, 23.774] },
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 64", ageDays: 1948, sd: [11.376, 13.067, 14.759, 19.034, 24.946, 28.75, 32.554], p: [14.978, 16.652, 19.034, 21.851, 24.535] },
  { indicator: "WEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 120", ageDays: 3652, sd: [17.634, 20.42, 23.206, 31.159, 45.038, 56.434, 67.829], p: [23.581, 26.551, 31.159, 37.283, 43.938] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 61", ageDays: 1857, sd: [91.899, 96.49, 101.082, 110.265, 119.448, 124.039, 128.63], p: [101.629, 105.506, 110.265, 115.023, 118.9] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 64", ageDays: 1948, sd: [93.129, 97.812, 102.496, 111.864, 121.231, 125.915, 130.599], p: [103.054, 107.009, 111.864, 116.718, 120.673] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 228", ageDays: 6939, sd: [147.35, 154.648, 161.947, 176.543, 191.14, 198.438, 205.736], p: [162.817, 168.979, 176.543, 184.107, 190.27] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 61", ageDays: 1857, sd: [11.204, 12.118, 13.031, 15.264, 18.259, 20.166, 22.072], p: [13.148, 14.03, 15.264, 16.7, 18.052] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 64", ageDays: 1948, sd: [11.205, 12.114, 13.022, 15.26, 18.308, 20.277, 22.247], p: [13.138, 14.02, 15.26, 16.714, 18.096] },
  { indicator: "BMI_FOR_AGE", sex: "MALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 228", ageDays: 6939, sd: [14.156, 15.855, 17.554, 22.188, 29.716, 35.516, 41.317], p: [17.779, 19.539, 22.188, 25.584, 29.14] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 61", ageDays: 1857, sd: [10.742, 12.352, 13.961, 18.258, 24.817, 29.468, 34.118], p: [14.173, 15.821, 18.258, 21.288, 24.336] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 64", ageDays: 1948, sd: [11.0, 12.662, 14.324, 18.781, 25.637, 30.535, 35.433], p: [14.544, 16.25, 18.781, 21.941, 25.132] },
  { indicator: "WEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 120", ageDays: 3652, sd: [17.298, 20.286, 23.274, 31.858, 46.89, 59.177, 71.465], p: [23.676, 26.877, 31.858, 38.493, 45.7] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 61", ageDays: 1857, sd: [90.509, 95.282, 100.055, 109.602, 119.148, 123.921, 128.694], p: [100.624, 104.655, 109.602, 114.549, 118.579] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 64", ageDays: 1948, sd: [91.676, 96.547, 101.418, 111.16, 120.902, 125.773, 130.644], p: [101.998, 106.111, 111.16, 116.208, 120.321] },
  { indicator: "LENGTH_HEIGHT_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 228", ageDays: 6939, sd: [136.991, 143.532, 150.073, 163.155, 176.237, 182.777, 189.318], p: [150.853, 156.376, 163.155, 169.934, 175.457] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 61", ageDays: 1857, sd: [10.793, 11.77, 12.748, 15.244, 18.858, 21.34, 23.821], p: [12.874, 13.846, 15.244, 16.936, 18.598] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 64", ageDays: 1948, sd: [10.775, 11.752, 12.728, 15.244, 18.946, 21.535, 24.123], p: [12.855, 13.831, 15.244, 16.967, 18.677] },
  { indicator: "BMI_FOR_AGE", sex: "FEMALE", reference: "WHO_GROWTH_REFERENCE_2007", row: "month 228", ageDays: 6939, sd: [12.951, 14.724, 16.497, 21.427, 29.67, 36.179, 42.689], p: [16.734, 18.593, 21.427, 25.113, 29.03] },
];
