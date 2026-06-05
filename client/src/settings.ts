export const cameraSettings = {
  sensitivity: parseFloat(localStorage.getItem('cam_sens') || '0.002'),
  fov: parseFloat(localStorage.getItem('cam_fov') || '1.0'),
  crosshairStyle: (localStorage.getItem('crosshair_style') || 'plus') as 'plus' | 'dot' | 'cross' | 'circle' | 'none',
  crosshairColor: localStorage.getItem('crosshair_color') || '#c3f400',
  touchSensitivity: parseFloat(localStorage.getItem('cam_touch_sens') || '0.005'),
};
