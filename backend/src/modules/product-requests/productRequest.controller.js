import asyncHandler from '../../middleware/asyncHandler.middleware.js';
import productRequestService from './productRequest.service.js';

class ProductRequestController {
  list = asyncHandler(async (req, res) => {
    const result = await productRequestService.listProductRequests(req.query, req.user);
    res.status(200).json({ success: true, data: result.productRequests, ...result });
  });

  getById = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.getProductRequestById(req.params.id, req.user);
    res.status(200).json({ success: true, data: productRequest });
  });

  create = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.createProductRequest(
      req.body,
      req.files || [],
      req.user,
      req,
    );
    res.status(201).json({
      success: true,
      message: 'Product request created and submitted for approval.',
      data: productRequest,
    });
  });

  resubmit = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.resubmitProductRequest(
      req.params.id,
      req.body,
      req.files || [],
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Product request resubmitted for approval.',
      data: productRequest,
    });
  });

  approve = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.approveProductRequest(
      req.params.id,
      req.body?.remarks || '',
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Product request approved.',
      data: productRequest,
    });
  });

  reject = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.rejectProductRequest(
      req.params.id,
      req.body.rejectionReason,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Product request rejected.',
      data: productRequest,
    });
  });

  requestClarification = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.requestClarification(
      req.params.id,
      req.body.remarks,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Clarification requested on product request.',
      data: productRequest,
    });
  });

  hold = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.holdProductRequest(
      req.params.id,
      req.body.reason,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Product request placed on hold.',
      data: productRequest,
    });
  });

  block = asyncHandler(async (req, res) => {
    const productRequest = await productRequestService.blockProductRequest(
      req.params.id,
      req.body.reason,
      req.user,
      req,
    );
    res.status(200).json({
      success: true,
      message: 'Product request blocked.',
      data: productRequest,
    });
  });
}

export default new ProductRequestController();
