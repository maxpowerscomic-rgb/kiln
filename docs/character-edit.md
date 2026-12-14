Run at repository root with fresh output names.

    echo '{"flare":0.34,"rename":"yes"}' > court-options.json
    node bin/kiln.js verify court --tests=character
    node bin/kiln.js variant court court --parts=garment,crown0,crown1 --options=court-options.json --steps=12 --costs --out=court-edit.glb

Use part option id or meta.partIds mapping current names to fixed original IDs. Legacy names are fallback IDs. The swap preserves base names and reports donor renames. Shared baked atlases and fracture are unsupported. Smooth weights transfer from nearest original vertices. Use --max-stretch-mm=100 to reject excessive sampled elongation before publishing. The PNG marks each version's worst sampled edge independently. The fixture deliberately stresses a flared skirt. This is not cloth simulation.

k.fibres(name,guides,{radius:.01,bone:'head'}) takes arrays of 3D points. Unbaked palette fibres switch to crossed translucent ribbons when cheaper. Check transparency sorting on target hardware.
