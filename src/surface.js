// Surface mesh of one labeled structure, for the 3D view.
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkImageMarchingCubes from '@kitware/vtk.js/Filters/General/ImageMarchingCubes';
import vtkWindowedSincPolyDataFilter from '@kitware/vtk.js/Filters/General/WindowedSincPolyDataFilter';
import vtkPolyDataNormals from '@kitware/vtk.js/Filters/Core/PolyDataNormals';

// mask: { data: Uint8Array of 0/1, dimensions, offset }, a box cut out of the CT
// volume with an empty border, so that the surface closes. offset is the volume
// index of the box's first voxel, and step (default 1) the voxels per box sample.
// imageData is the CT volume's, which places it. With `smooth`, the voxel steps
// are removed, at the cost of thinning very fine parts; without it, only the
// corners are rounded.
export function buildSurface(imageData, { data, dimensions, offset, step = [1, 1, 1] }, rgb, opacity = 1, smooth = true) {
  const box = vtkImageData.newInstance();
  box.setDimensions(dimensions);
  box.getPointData().setScalars(vtkDataArray.newInstance({ values: data, numberOfComponents: 1 }));
  const cubes = vtkImageMarchingCubes.newInstance({ contourValue: 0.5, mergePoints: true });
  cubes.setInputData(box);
  const mesh = cubes.getOutputData();

  // From box indices to patient coordinates.
  const points = mesh.getPoints().getData();
  for (let p = 0; p < points.length; p += 3) {
    const world = imageData.indexToWorld([0, 1, 2].map((a) => points[p + a] * step[a] + offset[a]));
    points.set(world, p);
  }
  mesh.getPoints().modified();

  // Windowed-sinc smoothing keeps the overall size of a shape. A lower passBand
  // flattens wider steps, such as those between thick slices.
  const sinc = vtkWindowedSincPolyDataFilter.newInstance(
    smooth ? { numberOfIterations: 30, passBand: 0.01 } : { numberOfIterations: 20, passBand: 0.1 },
  );
  sinc.setInputData(mesh);
  const normals = vtkPolyDataNormals.newInstance();
  normals.setInputData(sinc.getOutputData());

  const mapper = vtkMapper.newInstance();
  mapper.setInputData(normals.getOutputData());
  mapper.setScalarVisibility(false);
  const actor = vtkActor.newInstance();
  actor.setMapper(mapper);
  actor.getProperty().set({
    color: rgb.map((c) => c / 255),
    opacity,
    ambient: 0.2,
    diffuse: 0.8,
    specular: 0.15,
    specularPower: 20,
  });
  return actor;
}
